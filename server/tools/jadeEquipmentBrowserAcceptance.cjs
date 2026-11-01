'use strict';
const fs = require('node:fs/promises'), path = require('node:path'), assert = require('node:assert/strict');
const { chromium, settings } = require('./browserRuntime.cjs');
async function main() {
    const rt = settings(), cold = process.argv.includes('--cold');
    assert.equal(rt.origin, 'http://127.0.0.1:19990');
    assert.equal(process.env.WS_PORT, '19991');
    assert.ok(rt.dbFile.replaceAll('\\', '/').includes('/runtime-verification/jade-equipment-atomic/'));
    const { Db } = await import('../src/db/db.ts'), { Repo } = await import('../src/db/repo.ts'), { Player } = await import('../src/game/player.ts');
    const { createHero } = await import('../src/game/modules/hero.ts'), { decode, ByteReader } = await import('../src/net/codec.ts');
    const recv = JSON.parse(await fs.readFile(path.join(__dirname, '../data/protocol/recv.json'))), fixtureFile = path.join(rt.outputRoot, 'fixture.json');
    const output = path.join(rt.outputRoot, 'jade-equipment-browser-' + Date.now());
    await fs.mkdir(output, { recursive: true });
    const inDb = action => { const db = new Db(rt.dbFile); try {
        return action(new Repo(db));
    }
    finally {
        db.close();
    } };
    const fixture = cold ? JSON.parse(await fs.readFile(fixtureFile, 'utf8')) : inDb(repo => {
        assert.equal(repo.allRoles(1).length, 0);
        const account = 'jade_equipment_' + Date.now(), a = repo.findOrCreateAccount({ account, zoneId: 1 });
        const p = new Player(repo, repo.createRole({ accountId: a.id, zoneId: 1, name: '玉石移转', lev: 220, career: 1, sex: 1, realm: 1, gold: 0 }));
        const attrs = lev => [{ type: 7, target: 0, value: lev, desc: '' }, { type: 8, target: 0, value: 30, desc: '' }, { type: 15, target: 0, value: 0, desc: '' }, { type: 17, target: 0, value: 0, desc: '' }];
        const heroes = [105010, 101010].map((id, i) => createHero(id, i + 1, 100, 6));
        heroes[0].jade_list = [{ id: 1001, base_id: 4000203, pos: 1, bind: 0, lev: 0, exattr: attrs(2) }, { id: 1004, base_id: 4000103, pos: 2, bind: 1, lev: 0, exattr: [] }];
        heroes[1].jade_list = [{ id: 1002, base_id: 4000204, pos: 1, bind: 1, lev: 0, exattr: attrs(3) }];
        p.set('hero', { heroes, next_id: 3, max_num: 100, buy_count: 0 });
        p.set('formation', { pos: { 1: 1 } });
        p.set('bag', { next_id: 2000, items: [{ id: 1003, base_id: 4000205, num: 2, bind: 1, lev: 0, exattr: [] }, { id: 1005, base_id: 4000403, num: 1, bind: 1, lev: 0, exattr: [] }] });
        p.set('wallet', { res: { '-2': 100000, '-3': 1000 } });
        assert.equal(p.flush(true), true);
        return { account, rid: p.rid, attrs: { 1001: attrs(2), 1002: attrs(3) } };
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
        page.on('websocket', ws => { assert.equal(new URL(ws.url()).port, '19991'); ws.on('framereceived', frame => { if (typeof frame.payload === 'string')
            return; const b = Buffer.from(frame.payload), cmd = b.readUInt16LE(4); if ([17000, 20000, 20002, 20050, 20051, 20052, 20053].includes(cmd))
            packets.push({ cmd, data: decode(recv[cmd], new ByteReader(b.subarray(6))) }); }); });
        const native = async (cmd, action, arg) => { const start = packets.length; await page.evaluate(action, arg); const end = Date.now() + 15000; while (Date.now() < end) {
            const r = packets.slice(start).find(r => r.cmd === cmd);
            if (r)
                return r.data;
            await page.waitForTimeout(50);
        } throw Error('Missing response ' + cmd); };
        const ask = (cmd, data = {}) => native(cmd, ({ cmd, data }) => NetMgr.gInst().sendMsg(cmd, data), { cmd, data });
        const sameIds = saved => {
            const all = [...saved.bag.items, ...saved.hero.heroes.flatMap(h => h.jade_list)];
            for (const id of [1001, 1002, 1003, 1004, 1005])
                assert.equal(all.filter(e => e.id === id).length, 1);
            for (const id of [1001, 1002])
                assert.deepEqual(all.find(e => e.id === id).exattr, fixture.attrs[id]);
            assert.equal(all.find(e => e.id === 1001).bind, 0);
        };
        const at = (saved, hero, pos) => saved.hero.heroes.find(h => h.id === hero).jade_list.find(e => e.pos === pos)?.id;
        await page.goto(rt.origin + '/index.html');
        await page.waitForFunction(() => globalThis.LoginCtrl?.gLoginCtrl?.m_sltPoy);
        await page.evaluate(a => LoginCtrl.gInst().startLogin(a), fixture.account);
        await page.waitForFunction(() => !!LoginCtrl.gInst().m_curSelectServerData);
        await page.evaluate(() => LoginCtrl.gInst().connectServer());
        await page.waitForFunction(() => !!RoleCtrl.gInst().getRoleInfo() && HangupCtrl.gInst().m_curStageId > 0);
        await page.evaluate(() => { globalThis.__jadeEquipmentErrors = []; const n = NetMgr.gInst(), dispatch = n.dispatchEvent; n.dispatchEvent = function () { try {
            return dispatch.apply(this, arguments);
        }
        catch (e) {
            __jadeEquipmentErrors.push(e.stack || String(e));
            throw e;
        } }; ViewMgr.gInst().closeExceptPointView({ [ViewConst.mainUpUi]: true }); HeroCtrl.gInst().opHSysUi(0); });
        await ask(20000);
        await page.waitForFunction(() => !!HeroCtrl.gInst().getHeroDataByHeroId(1));
        await page.evaluate(() => { const h = HeroCtrl.gInst(); h.opHMainFun(h.getHeroDataByHeroId(1)); });
        await page.waitForFunction(() => ViewMgr.gInst().viewIsVisible(ViewConst.heroMainUi));
        const open = async (tab) => {
            await page.evaluate(() => HeroCtrl.gInst().opGhYs(1, 1));
            await page.waitForFunction(() => ViewMgr.gInst().getViewByName(ViewConst.heroChoiceSilkUi)?.hero_data?.id === 1);
            if (tab)
                await native(20053, () => ViewMgr.gInst().getViewByName(ViewConst.heroChoiceSilkUi).clickTab(1));
            await page.waitForFunction(tab => ViewMgr.gInst().getViewByName(ViewConst.heroChoiceSilkUi)?.cur_index === tab, tab);
        };
        const click = async (cmd, id, field) => {
            await page.waitForFunction(({ id, field }) => { const v = ViewMgr.gInst().getViewByName(ViewConst.heroChoiceSilkUi), i = v.lsction.source.findIndex(r => r[field] === id); return i >= 0 && !!v.cp5.getVirtualElementAt(i)?.btn; }, { id, field });
            const start = packets.length, result = await native(cmd, ({ id, field }) => { const v = ViewMgr.gInst().getViewByName(ViewConst.heroChoiceSilkUi), i = v.lsction.source.findIndex(r => r[field] === id); v.cp5.getVirtualElementAt(i).btn.dispatchEventWith(egret.TouchEvent.TOUCH_TAP, true); }, { id, field });
            assert.equal(result.res, 1, result.msg);
            const sent = packets.slice(start).map(p => p.cmd);
            assert.ok(sent.indexOf(20002) >= 0 && sent.indexOf(20002) < sent.indexOf(cmd));
        };
        const before = state();
        sameIds(before);
        if (cold) {
            assert.deepEqual(before, fixture.state);
            assert.equal(at(before, 1, 1), 2000);
            assert.equal(at(before, 2, 1), 1001);
            report.checks.push('Physical server restart restores exact split ID2000, both cultivated instances, binding, bag allocator, resources and final hero ownership');
        }
        else {
            await open(1);
            await page.waitForFunction(() => ViewMgr.gInst().getViewByName(ViewConst.heroChoiceSilkUi).lsction.source.some(r => r.hero_id === 2));
            await page.screenshot({ path: path.join(output, '01-original-donor.png') });
            await click(20052, 2, 'hero_id');
            const swapped = state();
            sameIds(swapped);
            assert.equal(at(swapped, 1, 1), 1002);
            assert.equal(at(swapped, 2, 1), 1001);
            assert.deepEqual(swapped.wallet, before.wallet);
            await page.waitForFunction(() => HeroCtrl.gInst().curHDt.ysList.some(e => e.id === 1002 && e.pos === 1));
            report.checks.push('The actual native steal-wear button commits both heroes before R20052, preserving original IDs1001/1002 and all cultivation/binding');
            assert.equal((await native(20051, () => HeroCtrl.gInst().send20051(1))).res, 1);
            const removed = state();
            sameIds(removed);
            assert.equal(at(removed, 1, 1), undefined);
            assert.ok(removed.bag.items.some(e => e.id === 1002));
            assert.equal((await ask(20051, { hero_id: 1, pos: 1 })).res, 0);
            assert.deepEqual(state(), removed);
            await page.waitForFunction(() => !HeroCtrl.gInst().curHDt.ysList.some(e => e.pos === 1));
            await open(0);
            await click(20050, 1003, 'silk_id');
            const equipped = state();
            sameIds(equipped);
            assert.equal(at(equipped, 1, 1), 2000);
            assert.equal(equipped.bag.next_id, 2001);
            assert.equal(equipped.bag.items.find(e => e.id === 1003).num, 1);
            assert.deepEqual(equipped.wallet, before.wallet);
            assert.ok(equipped.bag.items.some(e => e.id === 1002));
            await page.waitForFunction(() => HeroCtrl.gInst().curHDt.ysList.some(e => e.pos === 1 && e.id === 2000));
            report.checks.push('Native unwear returns cultivated1002 once, empty unwear is rejected, then the actual bag wear button splits one fresh2000 from stack1003 with no resource cost');
        }
        const stable = state();
        for (const [cmd, data] of [[20052, { src_hero_id: 1, src_pos: 1, tar_hero_id: 1, tar_pos: 1 }], [20052, { src_hero_id: 2, src_pos: 1, tar_hero_id: 1, tar_pos: 2 }], [20050, { hero_id: 1, pos: 1, item_id: 1005 }], [20050, { hero_id: 1, pos: 1, item_id: 2000 }], [20051, { hero_id: 1, pos: 8 }]]) {
            assert.equal((await ask(cmd, data)).res, 0);
            assert.deepEqual(state(), stable);
        }
        await open(1);
        await page.waitForFunction(() => ViewMgr.gInst().getViewByName(ViewConst.heroChoiceSilkUi).lsction.source.some(r => r.hero_id === 2 && r.star === 2));
        await page.waitForTimeout(800);
        await page.screenshot({ path: path.join(output, '02-final-original-donor.png') });
        report.checks.push((cold ? 'Cold' : 'Native') + ' same-cell/cross-type swaps, type4 bypass, worn-as-bag duplication and empty unwear all reject without SQL changes; original donor UI shows retained two-star1001');
        report.nativeErrors = await page.evaluate(() => __jadeEquipmentErrors);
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
            report.ui = await page.evaluate(() => { const h = HeroCtrl.gInst(), v = ViewMgr.gInst().getViewByName(ViewConst.heroChoiceSilkUi); return { hero: h.curHDt?.id, jade: h.curHDt?.ysList, tab: v?.cur_index, rows: v?.lsction?.source }; }).catch(() => null);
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
