'use strict';
const fs = require('node:fs/promises'), path = require('node:path'), assert = require('node:assert/strict');
const { chromium, settings } = require('./browserRuntime.cjs');
async function main() {
    const rt = settings(), cold = process.argv.includes('--cold');
    assert.equal(rt.origin, 'http://127.0.0.1:20120');
    assert.equal(process.env.WS_PORT, '20121');
    assert.ok(rt.dbFile.replaceAll('\\', '/').includes('/runtime-verification/jinnang-boundaries/'));
    const { Db } = await import('../src/db/db.ts'), { Repo } = await import('../src/db/repo.ts'), { Player } = await import('../src/game/player.ts');
    const { addByLabel } = await import('../src/game/services/wallet.ts');
    const { createHero } = await import('../src/game/modules/hero.ts'), { decode, ByteReader } = await import('../src/net/codec.ts');
    const recv = JSON.parse(await fs.readFile(path.join(__dirname, '../data/protocol/recv.json'))), fixtureFile = path.join(rt.outputRoot, 'fixture.json');
    const output = path.join(rt.outputRoot, 'jinnang-boundary-browser-' + Date.now());
    await fs.mkdir(output, { recursive: true });
    const inDb = action => { const db = new Db(rt.dbFile); try {
        return action(new Repo(db));
    }
    finally {
        db.close();
    } };
    const fixture = cold ? JSON.parse(await fs.readFile(fixtureFile,'utf8')) : inDb(repo=>{
      assert.equal(repo.allRoles(1).length,0);const roles=[];
      for(const mode of ['main','bad-json','bad-shape','missing']){
        const account='jinnang_boundary_'+mode+'_'+Date.now(),a=repo.findOrCreateAccount({account,zoneId:1});
        const p=new Player(repo,repo.createRole({accountId:a.id,zoneId:1,name:mode==='main'?'锦囊边界':mode,lev:220,career:1,sex:1,realm:1,gold:0}));
        const heroes=[105010,101010].map((base,i)=>createHero(base,i+1,100,15));
        heroes[1].jinnang_list=[{id:1001,base_id:9030010,pos:3,bind:0,exattr:[],note:'donor-trace'}];
        p.set('hero',{heroes,next_id:3,max_num:100,buy_count:0});p.set('formation',{pos:{1:1}});
        p.set('bag',{next_id:2000,items:[{id:1100,base_id:9030030,num:2,bind:0,lev:0,exattr:[],note:'split-trace'},{id:1101,base_id:9070020,num:1,bind:0,exattr:[],note:'recast-trace'},...(mode==='main'?[{id:1102,base_id:1000151,num:1000,bind:1}]:[])]});
        addByLabel(p,'strategy',1000);addByLabel(p,'gold',1000);p.flush(true);
        if(mode==='bad-json')repo.db.run('INSERT INTO role_module(rid,module,data,updated_at) VALUES(?,?,?,?)',p.rid,'jinnang','{broken',1793540000);
        if(mode==='bad-shape')repo.saveModule(p.rid,'jinnang',{skills:'broken',recastProgress:'broken'});
        roles.push({account,rid:p.rid,mode});
      }return{roles};
    });
    let role=fixture.roles[0];
    const state=()=>inDb(repo=>({hero:repo.loadModule(role.rid,'hero',null),bag:repo.loadModule(role.rid,'bag',null),wallet:repo.loadModule(role.rid,'wallet',null),silk:repo.loadModule(role.rid,'jinnang',null)}));
    const rawSilk=()=>inDb(repo=>repo.db.get('SELECT data FROM role_module WHERE rid=? AND module=?',role.rid,'jinnang')?.data??null);
    const report = { cold, checks: [], errors: [], resources: [], nativeErrors: [] }, browser = await chromium.launch({ headless: true });
    let page;
    try {
        page = await browser.newPage({ viewport: { width: 900, height: 1000 } });
        const packets = [];
        page.on('pageerror', e => report.errors.push(e.message));
        page.on('requestfailed', r => report.resources.push(new URL(r.url()).pathname));
        page.on('response', r => { if (r.status() >= 400)
            report.resources.push(new URL(r.url()).pathname); });
        page.on('websocket', ws => { assert.equal(new URL(ws.url()).port, '20121'); ws.on('framereceived', frame => { if (typeof frame.payload === 'string')
            return; const b = Buffer.from(frame.payload), cmd = b.readUInt16LE(4); if ([17000,20000,20002,20030,20031,20032,20033,20034,20035,20036,20037,20038].includes(cmd))
            packets.push({ cmd, data: decode(recv[cmd], new ByteReader(b.subarray(6))) }); }); });
        const native = async (cmd, action, arg) => { const start = packets.length; await page.evaluate(action, arg); const end = Date.now() + 15000; while (Date.now() < end) {
            const r = packets.slice(start).find(r => r.cmd === cmd);
            if (r)
                return r.data;
            await page.waitForTimeout(50);
        } throw Error('Missing response ' + cmd); };
        const ask = (cmd, data = {}) => native(cmd, ({ cmd, data }) => NetMgr.gInst().sendMsg(cmd, data), { cmd, data });
        const login=async selected=>{
          role=selected;
          if(page.url()!=='about:blank'){report.nativeErrors.push(...await page.evaluate(()=>__jinnangBoundaryErrors||[]));await page.waitForLoadState('networkidle',{timeout:25000});}
          await page.goto(rt.origin+'/index.html');await page.waitForFunction(()=>globalThis.LoginCtrl?.gLoginCtrl?.m_sltPoy);
          await page.evaluate(account=>LoginCtrl.gInst().startLogin(account),role.account);await page.waitForFunction(()=>!!LoginCtrl.gInst().m_curSelectServerData);await page.evaluate(()=>LoginCtrl.gInst().connectServer());
          await page.waitForFunction(()=>!!RoleCtrl.gInst().getRoleInfo()&&HangupCtrl.gInst().m_curStageId>0);
          await page.evaluate(()=>{globalThis.__jinnangBoundaryErrors=[];const n=NetMgr.gInst(),dispatch=n.dispatchEvent;n.dispatchEvent=function(){try{return dispatch.apply(this,arguments);}catch(e){__jinnangBoundaryErrors.push(e.stack||String(e));throw e;}};ViewMgr.gInst().closeExceptPointView({[ViewConst.mainUpUi]:true});HeroCtrl.gInst().opHSysUi(0);});
          await ask(20000);await page.waitForFunction(()=>!!HeroCtrl.gInst().getHeroDataByHeroId(2));await page.evaluate(()=>{const h=HeroCtrl.gInst();h.opHMainFun(h.getHeroDataByHeroId(1));});await page.waitForFunction(()=>HeroCtrl.gInst().curHDt?.id===1);
        };
        const equip=async(pos,id,other=false)=>{
          await page.evaluate(pos=>HeroCtrl.gInst().openHeroChoiceSilkUi(HeroCtrl.gInst().curHDt,pos),pos);await page.waitForFunction(()=>ViewMgr.gInst().getViewByName(ViewConst.heroChoiceSilkUi)?.lsction);
          if(other)await native(20033,()=>ViewMgr.gInst().getViewByName(ViewConst.heroChoiceSilkUi).cp0.getChildByName('itemGroup2').dispatchEventWith(egret.TouchEvent.TOUCH_TAP,true));
          await page.waitForFunction(({id,other})=>{const l=ViewMgr.gInst().getViewByName(ViewConst.heroChoiceSilkUi)?.cp5;return l&&Array.from({length:l.numChildren},(_,i)=>l.getChildAt(i)).some(r=>other?r.item_data?.hero_id===2&&r.item_data?.silk_base_id===id:r.item_data?.silk_id===id);},{id,other});
          const start=packets.length,cmd=other?20032:20030;
          const reply=await native(cmd,({id,other})=>{const l=ViewMgr.gInst().getViewByName(ViewConst.heroChoiceSilkUi).cp5,r=Array.from({length:l.numChildren},(_,i)=>l.getChildAt(i)).find(r=>other?r.item_data?.hero_id===2&&r.item_data?.silk_base_id===id:r.item_data?.silk_id===id);r.btn.dispatchEventWith(egret.TouchEvent.TOUCH_TAP,true);},{id,other});
          assert.equal(reply.res,1,reply.msg);const order=packets.slice(start).map(p=>p.cmd);assert.ok(order.indexOf(20002)>=0&&order.indexOf(20002)<order.indexOf(cmd));
          await page.waitForFunction(pos=>HeroCtrl.gInst().curHDt.jinnang_list.some(e=>e.pos===pos),pos);await page.waitForFunction(()=>!ViewMgr.gInst().getViewByName(ViewConst.heroChoiceSilkUi)?.visible);
        };
        const openRecast=async()=>{
          await page.waitForFunction(()=>!!BackpackCtrl.gInst().GetItemById(1101));
          const start=packets.length;await page.evaluate(()=>{const item=BackpackCtrl.gInst().GetItemById(1101);TipsCtrl.gInst().sSpSilkTsDt(item,1,0,0);});
          await page.waitForFunction(()=>ViewMgr.gInst().getViewByName(ViewConst.spSilkTs)?.cp8?.visible);await page.evaluate(()=>ViewMgr.gInst().getViewByName(ViewConst.spSilkTs).cp8.dispatchEventWith(egret.TouchEvent.TOUCH_TAP,true));
          await page.waitForFunction(()=>ViewMgr.gInst().getViewByName(ViewConst.hSpSilkCzUi)?.id===1101);
          const until=Date.now()+15000;while(Date.now()<until&&!packets.slice(start).some(p=>p.cmd===20038))await page.waitForTimeout(50);
          assert.ok(packets.slice(start).some(p=>p.cmd===20038));
          await page.waitForFunction(count=>{const v=ViewMgr.gInst().getViewByName(ViewConst.hSpSilkCzUi);return v?.cp10?.maximum===10&&v.cp10.value===count&&v.cp5.text.endsWith('/300')&&v.cp6.text.endsWith('/300');},state().silk?.recastProgress?.['3']??0);

        };
        await login(role);const before=state();
        for(const [cmd,args]of [[20033,{hero_id:1}],[20036,{}],[20038,{type:3}],[20038,{type:4}]])assert.ok(await ask(cmd,args));assert.deepEqual(state(),before);
        if(cold){assert.deepEqual(before,fixture.state);report.checks.push('Physical same-database restart restores exact split/returned IDs, metadata, donor transfer, applied red candidate, one wish and lucky count1; queries remain readonly');}
        else{
          assert.equal(rawSilk(),null);report.checks.push('Four actual native query replies preserve absent jinnang SQL, hero/bag ownership and all resources');
          await equip(1,1100);let saved=state();assert.equal(saved.hero.heroes[0].jinnang_list[0].id,2000);assert.equal(saved.hero.heroes[0].jinnang_list[0].note,'split-trace');assert.equal(saved.bag.items.find(e=>e.id===1100).num,1);
          assert.equal((await native(20031,()=>HeroCtrl.gInst().send20031(1,1))).res,1);await page.waitForFunction(()=>!HeroCtrl.gInst().curHDt.jinnang_list.some(e=>e.pos===1));saved=state();assert.equal(saved.bag.items.find(e=>e.id===2000).note,'split-trace');assert.equal(saved.bag.items.find(e=>e.id===2000).bind,0);
          await equip(1,9030010,true);saved=state();assert.equal(saved.hero.heroes[0].jinnang_list.find(e=>e.pos===1).id,1001);assert.equal(saved.hero.heroes[0].jinnang_list.find(e=>e.pos===1).note,'donor-trace');assert.equal(saved.hero.heroes[1].jinnang_list.length,0);
          report.checks.push('Actual native wear/unwear/steal-wear preserve metadata, unbound identity and exact stack split2000; snapshots precede acknowledgements');
          await openRecast();assert.equal((await native(20036,()=>ViewMgr.gInst().getViewByName(ViewConst.hSpSilkCzUi).cp13.dispatchEventWith(egret.TouchEvent.TOUCH_TAP,true))).skill_list.length,0);
          await page.waitForFunction(()=>ViewMgr.gInst().getViewByName(ViewConst.hSkillXyUi)?.cp3?.numChildren>0);
          const wish=await page.evaluate(()=>{const l=ViewMgr.gInst().getViewByName(ViewConst.hSkillXyUi).cp3,r=Array.from({length:l.numChildren},(_,i)=>l.getChildAt(i)).find(r=>r.data?.id);r.dispatchEventWith(egret.TouchEvent.TOUCH_TAP,true);return r.data.id;});
          assert.equal((await native(20037,()=>ViewMgr.gInst().getViewByName(ViewConst.hSkillXyUi).cp5.dispatchEventWith(egret.TouchEvent.TOUCH_TAP,true))).res,1);assert.deepEqual(state().silk.skills,[wish]);
          const start=packets.length;assert.equal((await native(20034,()=>ViewMgr.gInst().getViewByName(ViewConst.hSpSilkCzUi).cp25.dispatchEventWith(egret.TouchEvent.TOUCH_TAP,true))).res,1);
          const order=packets.slice(start).map(p=>p.cmd);assert.ok(order.indexOf(20002)>=0&&order.indexOf(20002)<order.indexOf(20034));await page.waitForFunction(()=>ViewMgr.gInst().getViewByName(ViewConst.hSpSilkCzUi).listC2.source.length>0);
          saved=state();assert.equal(saved.wallet.res['-54'],700);assert.equal(saved.bag.items.find(e=>e.id===1102).num,700);assert.equal(saved.silk.recastProgress['3'],1);
          const candidate=saved.bag.items.find(e=>e.id===1101).exattr.filter(e=>e.type>=30&&e.type<=33);
          assert.equal((await native(20035,()=>ViewMgr.gInst().getViewByName(ViewConst.hSpSilkCzUi).cp12.dispatchEventWith(egret.TouchEvent.TOUCH_TAP,true))).res,1);await page.waitForFunction(()=>!ViewMgr.gInst().getViewByName(ViewConst.hSpSilkCzUi).listC2.source.length);
          const applied=state().bag.items.find(e=>e.id===1101);for(const value of candidate)assert.equal(applied.exattr.find(e=>e.type===value.type+4)?.value||0,value.value);assert.equal(applied.note,'recast-trace');
          report.checks.push('Original wish-selection, recast and apply buttons retain exact skill, charge300 strategy and300 stones, keep lucky count1 and preserve special-instance metadata');
          fixture.state=state();
        }
        const stable=state();for(const [cmd,args]of [[20032,{src_hero_id:1,src_pos:1,tar_hero_id:1,tar_pos:1}],[20034,{hero_id:0,item_id:1100,type:1}],[20035,{hero_id:0,item_id:1101,type:1}]]){assert.equal((await ask(cmd,args)).res,0);assert.deepEqual(state(),stable);}
        if(cold)await openRecast();await page.waitForTimeout(700);await page.screenshot({path:path.join(output,'01-main-native-recast.png')});
        for(const selected of fixture.roles.slice(1)){
          await login(selected);const raw=rawSilk(),before=state();for(const [cmd,args]of [[20033,{hero_id:1}],[20036,{}],[20038,{type:3}],[20038,{type:4}]])assert.ok(await ask(cmd,args));
          assert.equal((await ask(20037,{skill_list:[{skill_id:selected.mode==='missing'?999999:fixture.state.silk.skills[0]}]})).res,0);assert.equal((await ask(20034,{hero_id:0,item_id:1101,type:1})).res,0);
          assert.equal(rawSilk(),raw);assert.deepEqual(state().wallet,before.wallet);assert.deepEqual(state().bag,before.bag);
          report.checks.push(selected.mode+': native safe queries and rejected skill save/recast retain exact raw jinnang SQL, materials and resources through login');
        }
        report.nativeErrors.push(...await page.evaluate(() => __jinnangBoundaryErrors));
        assert.deepEqual(report.errors, []);
        assert.deepEqual(report.resources, []);
        assert.deepEqual(report.nativeErrors, []);
        report.passed = true;
        if (!cold) {
            await fs.writeFile(fixtureFile, JSON.stringify(fixture));
        }
    }
    catch (error) {
        report.passed = false;
        report.error = error.stack;
        process.exitCode = 1;
        if (page) {
            report.ui=await page.evaluate(()=>{const v=ViewMgr.gInst().getViewByName(ViewConst.hSpSilkCzUi);return{hero:HeroCtrl.gInst().curHDt?.id,special:v?.id,maximum:v?.cp10?.maximum,value:v?.cp10?.value,costs:[v?.cp5?.text,v?.cp6?.text]};}).catch(()=>null);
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
