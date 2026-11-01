'use strict';
const fs = require('node:fs/promises'), path = require('node:path'), assert = require('node:assert/strict');
const { chromium, settings } = require('./browserRuntime.cjs');
async function main() {
    const rt = settings(), cold = process.argv.includes('--cold');
    assert.equal(rt.origin, 'http://127.0.0.1:20110');
    assert.equal(process.env.WS_PORT, '20111');
    assert.ok(rt.dbFile.replaceAll('\\', '/').includes('/runtime-verification/seal-atomic/'));
    const { Db } = await import('../src/db/db.ts'), { Repo } = await import('../src/db/repo.ts'), { Player } = await import('../src/game/player.ts');
    const { addByLabel } = await import('../src/game/services/wallet.ts');
    const { createHero } = await import('../src/game/modules/hero.ts'), { decode, ByteReader } = await import('../src/net/codec.ts');
    const recv = JSON.parse(await fs.readFile(path.join(__dirname, '../data/protocol/recv.json'))), fixtureFile = path.join(rt.outputRoot, 'fixture.json');
    const output = path.join(rt.outputRoot, 'seal-atomic-browser-' + Date.now());
    await fs.mkdir(output, { recursive: true });
    const inDb = action => { const db = new Db(rt.dbFile); try {
        return action(new Repo(db));
    }
    finally {
        db.close();
    } };
    const fixture = cold ? JSON.parse(await fs.readFile(fixtureFile, 'utf8')) : inDb(repo => {
        assert.equal(repo.allRoles(1).length, 0);
        const account = 'seal_atomic_' + Date.now(), a = repo.findOrCreateAccount({ account, zoneId: 1 });
        const p = new Player(repo, repo.createRole({ accountId: a.id, zoneId: 1, name: '宝器培养', lev: 220, career: 1, sex: 1, realm: 1, gold: 0 }));
        const hero=createHero(105010,1,100,6);
        hero.seal_list=[{id:800,base_id:6001010,pos:1,bind:0,lev:0,exattr:[],note:'old-keep'}];
        hero.dragon_seal_list=[{pos:1,dragon_seal_lev:0,dragon_destiny_lev:0}];
        p.set('hero',{heroes:[hero],next_id:2,max_num:100,buy_count:0,note:'seal-native'});
        p.set('formation',{pos:{1:1}});
        p.set('bag',{next_id:2000,items:[{id:1100,base_id:6001010,num:3,bind:1,lev:0,exattr:[]},{id:1101,base_id:6002010,num:2,bind:0,lev:0,exattr:[],note:'split-keep'},{id:1102,base_id:1000230,num:20,bind:1},{id:1103,base_id:6001030,num:1,bind:1,exattr:[]}]});
        for(const [label,num] of [['gold',1000],['coin',100000],['ware_soul',50000],['hero_soul',0]])addByLabel(p,label,num);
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
        page.on('websocket', ws => { assert.equal(new URL(ws.url()).port, '20111'); ws.on('framereceived', frame => { if (typeof frame.payload === 'string')
            return; const b = Buffer.from(frame.payload), cmd = b.readUInt16LE(4); if ([17000,20000,20002,20040,20041,20042,20043,20044].includes(cmd))
            packets.push({ cmd, data: decode(recv[cmd], new ByteReader(b.subarray(6))) }); }); });
        const native = async (cmd, action, arg) => { const start = packets.length; await page.evaluate(action, arg); const end = Date.now() + 15000; while (Date.now() < end) {
            const r = packets.slice(start).find(r => r.cmd === cmd);
            if (r)
                return r.data;
            await page.waitForTimeout(50);
        } throw Error('Missing response ' + cmd); };
        const ask = (cmd, data = {}) => native(cmd, ({ cmd, data }) => NetMgr.gInst().sendMsg(cmd, data), { cmd, data });
        const worn=saved=>saved.hero.heroes[0].seal_list[0];
        const attr=(e,type)=>e?.exattr?.find(a=>a.type===type)?.value??0;
        await page.goto(rt.origin + '/index.html');
        await page.waitForFunction(() => globalThis.LoginCtrl?.gLoginCtrl?.m_sltPoy);
        await page.evaluate(a => LoginCtrl.gInst().startLogin(a), fixture.account);
        await page.waitForFunction(() => !!LoginCtrl.gInst().m_curSelectServerData);
        await page.evaluate(() => LoginCtrl.gInst().connectServer());
        await page.waitForFunction(() => !!RoleCtrl.gInst().getRoleInfo() && HangupCtrl.gInst().m_curStageId > 0);
        await page.evaluate(() => { globalThis.__sealAtomicErrors = []; const n = NetMgr.gInst(), dispatch = n.dispatchEvent; n.dispatchEvent = function () { try {
            return dispatch.apply(this, arguments);
        }
        catch (e) {
            __sealAtomicErrors.push(e.stack || String(e));
            throw e;
        } }; ViewMgr.gInst().closeExceptPointView({ [ViewConst.mainUpUi]: true }); HeroCtrl.gInst().opHSysUi(0); });
        await ask(20000);
        await page.waitForFunction(() => !!HeroCtrl.gInst().getHeroDataByHeroId(1));
        await page.evaluate(() => { const h = HeroCtrl.gInst(); h.opHMainFun(h.getHeroDataByHeroId(1)); });
        await page.waitForFunction(() => ViewMgr.gInst().viewIsVisible(ViewConst.heroMainUi));
        const success=async(cmd,action,arg)=>{
          const start=packets.length,result=await native(cmd,action,arg);assert.equal(result.res,1,result.msg);
          const order=packets.slice(start).map(p=>p.cmd);assert.ok(order.indexOf(20002)>=0&&order.indexOf(20002)<order.indexOf(cmd));
          const saved=state();await page.waitForFunction(expected=>{const got=HeroCtrl.gInst().getHeroDataByHeroId(1)?.seal_list;return got?.length===expected.length&&expected.every(e=>got.some(g=>g.id===e.id&&g.base_id===e.base_id&&e.exattr?.every(a=>g.exattr.some(b=>b.type===a.type&&b.value===a.value))));},saved.hero.heroes[0].seal_list);
          return saved;
        };
        const cultivate=async type=>{
          await page.evaluate(type=>{const h=HeroCtrl.gInst(),seal=h.getHeroDataByHeroId(1).seal_list.find(e=>e.pos===1);h.showHeroSealCultivate(seal,type);},type);
          await page.waitForFunction(type=>ViewMgr.gInst().getViewByName(ViewConst.heroSealCultivateUi)?.m_data?.type===type,type);
          await page.waitForTimeout(400);
        };
        const resolve=async id=>{
          await page.waitForFunction(id=>!!HeroCtrl.gInst().bagCtrl.GetItemById(id),id);
          const preview=await page.evaluate(id=>{const h=HeroCtrl.gInst(),cards=h.getSDataBag().filter(e=>e.id===id);h.resSealList=cards.map(e=>e.tag);return h.getResReWData().map(e=>({base_id:e.base_id,num:e.quantity}));},id);
          assert.ok(preview.length>0);return{preview,saved:await success(20044,()=>HeroCtrl.gInst().send20044())};
        };
        const before=state();
        if(cold){assert.deepEqual(before,fixture.state);assert.equal(before.hero.heroes[0].seal_list.length,0);assert.equal(before.hero.heroes[0].dragon_seal_list[0].dragon_seal_lev,0);report.checks.push('Physical same-database restart preserves exact returned clean instances, reset empty-slot growth, resources and allocator');}
        else{
          let saved=await success(20040,()=>HeroCtrl.gInst().send20040(1101));
          assert.equal(worn(saved).id,2000);assert.equal(worn(saved).note,'split-keep');assert.equal(saved.bag.items.find(i=>i.id===1101).num,1);assert.equal(saved.bag.items.find(i=>i.id===800).note,'old-keep');
          report.checks.push('Original wear splits exactly one independent2000 from stack1101, preserves binding/metadata and returns old800 once');
          await cultivate(0);
          saved=await success(20042,()=>ViewMgr.gInst().getViewByName(ViewConst.heroSealCultivateUi).cp27.dispatchEventWith(egret.TouchEvent.TOUCH_TAP,true));
          assert.equal(attr(worn(saved),3),1);assert.equal(saved.wallet.res['-76'],49500);assert.equal(saved.wallet.res['-2'],80000);
          await page.waitForFunction(()=>ViewMgr.gInst().getViewByName(ViewConst.heroSealCultivateUi)?.m_data?.lev===1);
          await page.screenshot({path:path.join(output,'01-native-strengthen.png')});
          await page.evaluate(()=>ViewMgr.gInst().getViewByName(ViewConst.heroSealCultivateUi).bar.selectTab(1));
          await page.waitForFunction(()=>ViewMgr.gInst().getViewByName(ViewConst.heroSealCultivateUi)?.m_data?.type===1);
          saved=await success(20043,()=>ViewMgr.gInst().getViewByName(ViewConst.heroSealCultivateUi).cp27.dispatchEventWith(egret.TouchEvent.TOUCH_TAP,true));
          assert.equal(attr(worn(saved),4),1);assert.equal(saved.bag.items.find(i=>i.id===1100).num,2);assert.equal(saved.bag.items.find(i=>i.id===1102).num,15);assert.equal(saved.wallet.res['-2'],60000);
          await page.waitForFunction(()=>ViewMgr.gInst().getViewByName(ViewConst.heroSealCultivateUi)?.m_data?.lev===1);
          await page.screenshot({path:path.join(output,'02-native-refine.png')});
          report.checks.push('Actual original strengthen/refine buttons persist exact500 ware soul,40000 coin,5 stones and one matching untrained seal; both item and slot projections refresh');
          saved=await success(20041,()=>HeroCtrl.gInst().send20041(1));assert.equal(saved.hero.heroes[0].seal_list.length,0);assert.equal(saved.hero.heroes[0].dragon_seal_list[0].dragon_seal_lev,0);
          assert.equal(attr(saved.bag.items.find(i=>i.id===2000),3),1);assert.equal(attr(saved.bag.items.find(i=>i.id===2000),4),1);
          await page.evaluate(()=>ViewMgr.gInst().closeView(ViewConst.heroSealCultivateUi));
          const trained=await resolve(2000);saved=trained.saved;report.trainedPreview=trained.preview;
          assert.equal(saved.wallet.res['-2'],100000);assert.equal(saved.wallet.res['-76'],50000);assert.equal(saved.bag.items.find(i=>i.id===1102).num,20);
          assert.equal(saved.bag.items.find(i=>i.id===2000).base_id,6002010);assert.equal(saved.bag.items.find(i=>i.id===2000).bind,0);assert.equal(attr(saved.bag.items.find(i=>i.id===2000),3),0);assert.equal(attr(saved.bag.items.find(i=>i.id===2000),4),0);
          assert.deepEqual(trained.preview.sort((a,b)=>a.base_id-b.base_id),[{base_id:4,num:40000},{base_id:20,num:500},{base_id:1000230,num:5},{base_id:6001010,num:1},{base_id:6002010,num:1}]);
          const fresh=await resolve(1100);saved=fresh.saved;report.freshPreview=fresh.preview;assert.deepEqual(fresh.preview,[{base_id:20,num:1000}]);
          assert.equal(saved.bag.items.some(i=>i.id===1100),false);assert.equal(saved.wallet.res['-76'],51000);assert.equal(saved.wallet.res['-45'],0);assert.equal(saved.wallet.res['-3'],1000);
          report.checks.push('Original card selector and send20044 match native preview for trained refunds, then two same-ID fresh cards consume exactly two seals for1000 ware soul and zero hero soul');
        }
        const stable=state();for(const [cmd,data]of [[20040,{hero_id:1,item_id:1103}],[20042,{hero_id:1,pos:1,up_num:0}],[20043,{hero_id:1,pos:1}],[20044,{list:[{id:1101,num:1},{id:1101,num:1}]}],[20044,{list:[{id:1101,num:0}]}],[20044,{list:[{id:1101,num:1},{id:999999,num:1}]}]]){assert.equal((await ask(cmd,data)).res,0);assert.deepEqual(state(),stable);}
        await page.evaluate(()=>{const h=HeroCtrl.gInst(),cards=h.getSDataBag().filter(e=>e.id===2000);h.resSealList=cards.map(e=>e.tag);h.openSeResReUi();});
        await page.waitForFunction(()=>ViewMgr.gInst().viewIsVisible(ViewConst.heroResolveRewardUi));await page.waitForTimeout(700);await page.screenshot({path:path.join(output,'03-final-native-resolve-preview.png')});
        report.checks.push('Wrong kingdom, empty cultivation, zero/over-stock and unknown mixed resolve all reject without SQL changes; original preview shows the retained clean blue seal can now yield2000 ware soul');
        report.nativeErrors = await page.evaluate(() => __sealAtomicErrors);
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
            report.ui=await page.evaluate(()=>({hero:HeroCtrl.gInst().getHeroDataByHeroId(1),cultivation:ViewMgr.gInst().getViewByName(ViewConst.heroSealCultivateUi)?.m_data})).catch(()=>null);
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
