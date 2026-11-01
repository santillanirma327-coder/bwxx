'use strict';
const fs = require('node:fs/promises'), path = require('node:path'), assert = require('node:assert/strict');
const { chromium, settings } = require('./browserRuntime.cjs');
async function main() {
    const rt = settings(), cold = process.argv.includes('--cold');
    assert.equal(rt.origin, 'http://127.0.0.1:19980');
    assert.equal(process.env.WS_PORT, '19981');
    assert.ok(rt.dbFile.replaceAll('\\', '/').includes('/runtime-verification/jade-candidates/'));
    const { Db } = await import('../src/db/db.ts'), { Repo } = await import('../src/db/repo.ts'), { Player } = await import('../src/game/player.ts');
    const { createHero } = await import('../src/game/modules/hero.ts'), { decode, ByteReader } = await import('../src/net/codec.ts');
    const recv = JSON.parse(await fs.readFile(path.join(__dirname, '../data/protocol/recv.json'))), fixtureFile = path.join(rt.outputRoot, 'fixture.json');
    const output = path.join(rt.outputRoot, 'jade-candidates-browser-' + Date.now());
    await fs.mkdir(output, { recursive: true });
    const inDb = action => { const db = new Db(rt.dbFile); try {
        return action(new Repo(db), db);
    }
    finally {
        db.close();
    } };
    const fixture = cold ? JSON.parse(await fs.readFile(fixtureFile, 'utf8')) : inDb((repo, db) => {
        assert.equal(repo.allRoles(1).length, 0);
        const account = 'jade_candidates_' + Date.now(), a = repo.findOrCreateAccount({ account, zoneId: 1 });
        const p = new Player(repo, repo.createRole({ accountId: a.id, zoneId: 1, name: '玉石候选', lev: 220, career: 1, sex: 1, realm: 1, gold: 0 }));
        const heroes = [105010, 101010, 102010, 103010].map((id, i) => createHero(id, i + 1, 100, 6));
        const jade = (id, pos, base_id, lev) => ({ id, pos, base_id, exattr: [{ type: 7, target: 0, value: lev, desc: '' }, { type: 15, target: 0, value: 0, desc: '' }, { type: 17, target: 0, value: 0, desc: '' }] });
        heroes[0].jade_list = [jade(1000, 1, 4000205, 2)];
        heroes[1].jade_list = [jade(1001, 1, 4000203, 2), jade(1003, 3, 4000303, 1)];
        heroes[1].jade_list[0].exattr.push({ type: 70000, target: 0, value: 999, desc: '保留旧词条' });
        heroes[2].jade_list = [jade(1002, 1, 4000204, 1), jade(1008, 8, 4000811, 1)];
        delete heroes[3].jade_list;
        p.set('hero', { heroes, next_id: 5, max_num: 100, buy_count: 0 });
        p.set('formation', { pos: { 1: 1 } });
        p.set('wallet', { res: { '-2': 100000, '-3': 1000 } });
        assert.equal(p.flush(true), true);
        return { account, rid: p.rid, raw: db.get('SELECT data FROM role_module WHERE rid=? AND module=?', p.rid, 'hero').data };
    });
    const raw = () => inDb((repo, db) => db.get('SELECT data FROM role_module WHERE rid=? AND module=?', fixture.rid, 'hero').data);
    const report = { cold, checks: [], errors: [], resources: [], nativeErrors: [] }, browser = await chromium.launch({ headless: true });
    let page;
    try {
        page = await browser.newPage({ viewport: { width: 900, height: 1000 } });
        const packets = [];
        page.on('pageerror', e => report.errors.push(e.message));
        page.on('requestfailed', r => report.resources.push(new URL(r.url()).pathname));
        page.on('response', r => { if (r.status() >= 400)
            report.resources.push(new URL(r.url()).pathname); });
        page.on('websocket', ws => { assert.equal(new URL(ws.url()).port, '19981'); ws.on('framereceived', frame => { if (typeof frame.payload === 'string')
            return; const b = Buffer.from(frame.payload), cmd = b.readUInt16LE(4); if ([20000, 20053].includes(cmd))
            packets.push({ cmd, data: decode(recv[cmd], new ByteReader(b.subarray(6))) }); }); });
        const native = async (cmd, action, arg) => { const start = packets.length; await page.evaluate(action, arg); const end = Date.now() + 15000; while (Date.now() < end) {
            const r = packets.slice(start).find(r => r.cmd === cmd);
            if (r)
                return r.data;
            await page.waitForTimeout(50);
        } throw Error('Missing response ' + cmd); };
        const ask = (cmd, data = {}) => native(cmd, ({ cmd, data }) => NetMgr.gInst().sendMsg(cmd, data), { cmd, data });
        await page.goto(rt.origin + '/index.html');
        await page.waitForFunction(() => globalThis.LoginCtrl?.gLoginCtrl?.m_sltPoy);
        await page.evaluate(a => LoginCtrl.gInst().startLogin(a), fixture.account);
        await page.waitForFunction(() => !!LoginCtrl.gInst().m_curSelectServerData);
        await page.evaluate(() => LoginCtrl.gInst().connectServer());
        await page.waitForFunction(() => !!RoleCtrl.gInst().getRoleInfo() && HangupCtrl.gInst().m_curStageId > 0);
        await page.evaluate(() => { globalThis.__jadeCandidateErrors = []; const n = NetMgr.gInst(), dispatch = n.dispatchEvent; n.dispatchEvent = function () { try {
            return dispatch.apply(this, arguments);
        }
        catch (e) {
            __jadeCandidateErrors.push(e.stack || String(e));
            throw e;
        } }; ViewMgr.gInst().closeExceptPointView({ [ViewConst.mainUpUi]: true }); HeroCtrl.gInst().opHSysUi(0); });
        await ask(20000);
        await page.waitForFunction(() => HeroCtrl.gInst().getHeroDataByHeroId(1));
        await page.evaluate(() => { const h = HeroCtrl.gInst(); h.opHMainFun(h.getHeroDataByHeroId(1)); });
        await page.waitForFunction(() => ViewMgr.gInst().viewIsVisible(ViewConst.heroMainUi));
        assert.equal(raw(), fixture.raw);
        const rows = await ask(20053, { hero_id: 1 });
        assert.deepEqual(rows.list.map(r => [r.hero_id, r.pos]), [[2, 1], [3, 1], [2, 3], [3, 8]]);
        assert.ok(rows.list.every(r => r.hero_id !== 1 && r.exattr.every(a => a.type !== 70000 && a.type !== 4464)));
        assert.equal(raw(), fixture.raw);
        report.checks.push((cold ? 'Cold' : 'Native') + ' hero_id-only R20053 returns four other-owned candidates at slots1/3/8; legacy attributes and absent slot lists remain byte-identical in SQLite');
        for (const [pos, count] of [[1, 2], [3, 1], [8, 1], [2, 0]]) {
            await page.evaluate(pos => HeroCtrl.gInst().opGhYs(1, pos), pos);
            await page.waitForFunction(() => ViewMgr.gInst().getViewByName(ViewConst.heroChoiceSilkUi)?.hero_data?.id === 1);
            await native(20053, () => ViewMgr.gInst().getViewByName(ViewConst.heroChoiceSilkUi).clickTab(1));
            await page.waitForFunction(({ pos, count }) => { const v = ViewMgr.gInst().getViewByName(ViewConst.heroChoiceSilkUi); return v.cur_index === 1 && v.lsction?.source?.length === count && v.lsction.source.every(r => r.silk_pos === pos && r.target_pos === pos && r.hero_id !== 1); }, { pos, count });
            if (count)
                await page.waitForFunction(() => !!ViewMgr.gInst().getViewByName(ViewConst.heroChoiceSilkUi).cp5.getVirtualElementAt(0)?.data);
            await page.waitForTimeout(800);
            await page.screenshot({ path: path.join(output, 'slot-' + pos + '.png') });
            assert.equal(raw(), fixture.raw);
            await page.evaluate(() => HeroCtrl.gInst().closeHeroChoiceSilkUi());
        }
        report.checks.push((cold ? 'Cold' : 'Native') + ' the original worn-jade tab filters slots1/3/8 to2/1/1 visible candidates, displays an empty slot2 and excludes the current hero');
        assert.equal(raw(), fixture.raw);
        report.nativeErrors = await page.evaluate(() => __jadeCandidateErrors);
        assert.deepEqual(report.errors, []);
        assert.deepEqual(report.resources, []);
        assert.deepEqual(report.nativeErrors, []);
        report.passed = true;
        if (!cold)
            await fs.writeFile(fixtureFile, JSON.stringify(fixture));
    }
    catch (error) {
        report.passed = false;
        report.error = error.stack;
        process.exitCode = 1;
        if (page) {
            report.ui = await page.evaluate(() => { const v = ViewMgr.gInst().getViewByName(ViewConst.heroChoiceSilkUi); return { hero: HeroCtrl.gInst().curHDt?.id, tab: v?.cur_index, rows: v?.lsction?.source }; }).catch(() => null);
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
